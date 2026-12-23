package sim

import (
	"cmp"
	"hash/fnv"
	"maps"
	"math"
	"slices"
	"sort"
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

type waiter struct {
	order uint64
	start func(*pool)
}

type pool struct {
	buffered         int
	waiting          float64
	rejected         int
	last             time.Duration
	busy             [intervals]float64
	active, capacity int
	primary          *pool
	order            uint64
	reads, local     []waiter
	vulnerable       bool
}

// The shard primary owns both FIFOs. A replica can take only a shared read.
func (r *replay) drain(s *pool) {
	p := s.primary
	r.observe(p, r.clock)
	for s.active < s.capacity {
		queue := &p.reads
		if s == p && p.vulnerable && r.during() {
			queue = &p.local
		} else if s == p && len(p.local) != 0 && (len(p.reads) == 0 || p.local[0].order < p.reads[0].order) {
			queue = &p.local
		}
		if len(*queue) == 0 {
			return
		}
		start := (*queue)[0].start
		(*queue)[0] = waiter{}
		*queue = (*queue)[1:]
		start(s)
	}
}

type point struct {
	pos uint64
	id  string
}

func address(id string) uint64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte(id))
	return h.Sum64()
}

func ring(ids []string) []point {
	points := make([]point, 0, len(ids)*64)
	for _, id := range ids {
		seed := address(id)
		for n := range uint64(64) {
			points = append(points, point{mix(seed ^ mix(n)), id})
		}
	}
	slices.SortFunc(points, func(a, b point) int { return cmp.Compare(a.pos, b.pos) })
	return points
}

func (r *replay) setup(t model.Topology) {
	// Finish integrals in a stable order, even when several queues remain.
	for _, id := range slices.Sorted(maps.Keys(r.stations)) {
		st := r.stations[id]
		st.replayHash = address(id)
		if st.algorithm.Valid() && r.plan.Policy.Balance == "hash" {
			r.rings[id] = ring(st.next)
		}
		if st.broker != nil {
			r.trackBroker(id, st.broker)
			continue
		}
		if st.pool == 0 {
			continue
		}
		size := 1
		if node, _ := t.Node(id); node.Kind == model.KindDatabase {
			size = r.plan.Policy.Shards * len(st.slots)
		}
		for i := range size {
			s := &pool{capacity: st.pool, vulnerable: r.plan.Incident == "outage" && id == r.plan.Target && i == 0}
			r.pools[id] = append(r.pools[id], s)
			s.primary = r.pools[id][i-i%len(st.slots)]
			if s.vulnerable {
				r.later(r.end, func() { r.drain(s) })
			}
			r.ordered = append(r.ordered, s)
		}
	}
}

func (r *replay) selectPool(st *station, a attempt) *pool {
	group := r.pools[st.id]
	count := len(st.slots)
	key := a.key()
	if r.plan.Policy.Uniform {
		key = a.id
	}
	offset := mix(key) % uint64(len(group)/count) * uint64(count)
	primary := group[offset]
	var best *pool
	if !primary.vulnerable || !r.during() {
		best = primary
	}
	if a.op.Kind == model.Read {
		for _, replica := range group[offset+1 : offset+uint64(count)] {
			if best == nil || replica.active <= best.active {
				best = replica
			}
		}
	}
	return best
}

func (r *replay) enter(id string, a attempt, done func(bool)) {
	st := r.stations[id]
	if r.measuring() {
		r.result.Calls[id]++
	}
	if st.broker != nil {
		r.publishMessage(st, a, done)
		return
	}
	if st.pool == 0 {
		r.stage(a, id, "service")
		r.later(r.cost(st, a), func() { r.forward(st, a, done) })
		return
	}
	s := r.selectPool(st, a)
	if s == nil {
		done(false)
		return
	}
	p := s.primary
	switch {
	case s.active < s.capacity:
		r.serve(st, s, a, done)
	case st.capacity > 0 && len(p.local)+len(p.reads) >= st.capacity:
		if r.measuring() {
			p.rejected++
		}
		done(false)
	default:
		r.observe(p, r.clock)
		r.stage(a, id, "queue")
		p.order++
		job := waiter{p.order, func(dst *pool) { r.serve(st, dst, a, done) }}
		if a.op.Kind == model.Read && len(st.slots) > 1 {
			p.reads = append(p.reads, job)
		} else {
			p.local = append(p.local, job)
		}
	}
}

func (r *replay) serve(st *station, s *pool, a attempt, done func(bool)) {
	r.observe(s, r.clock)
	r.stage(a, st.id, "service")
	s.active++
	delay := r.cost(st, a)
	if s.vulnerable && r.clock < r.end {
		delay = min(delay, max(0, r.start-r.clock))
	}
	r.later(delay, func() {
		r.observe(s, r.clock)
		s.active--
		r.drain(s)
		if s.vulnerable && r.during() {
			done(false)
			return
		}
		r.forward(st, a, done)
	})
}

func (r *replay) cost(st *station, a attempt) time.Duration {
	mean := st.hold
	if a.op.Kind == model.Write {
		mean = st.holdWrite
	}
	if cost, ok := st.perCall[a.op.Name]; ok {
		mean = cost
	}
	if !st.sampled {
		return mean
	}
	ns := float64(mean) + float64(st.rowCost[a.op.Name])
	if r.plan.Incident == "slow" && r.plan.Target == st.id && r.during() {
		ns *= 10
	}
	delay := -math.Log(draw(a.id^mix(a.number)^st.replayHash)) * ns
	return time.Duration(min(float64(r.cutoff()), delay))
}

func (r *replay) pick(st *station, a attempt) string {
	if st.routes != nil {
		return st.routes[a.op.Name]
	}
	policy := r.plan.Policy.Balance
	if policy == "" {
		policy = string(st.algorithm)
	}
	switch policy {
	case "hash":
		points := r.rings[st.id]
		key := mix(a.key())
		index := sort.Search(len(points), func(i int) bool { return points[i].pos >= key })
		return points[index%len(points)].id
	case string(model.LeastConnections):
		return r.least(st)
	case string(model.RandomChoice):
		return st.next[mix(a.id^st.replayHash^mix(a.number))%uint64(len(st.next))]
	default:
		id := st.next[st.rotation%len(st.next)]
		st.rotation++
		return id
	}
}

// Rotate the tie-break so a light workload does not always pick target 0.
func (r *replay) least(st *station) string {
	best := st.rotation
	for i := 1; i < len(st.next); i++ {
		n := (st.rotation + i) % len(st.next)
		if r.outstanding[st.next[n]] < r.outstanding[st.next[best]] {
			best = n
		}
	}
	st.rotation = (best + 1) % len(st.next)
	return st.next[best]
}

func (r *replay) forward(st *station, a attempt, done func(bool)) {
	if len(st.next) == 0 {
		done(true)
		return
	}
	id := st.next[0]
	if len(st.next) > 1 {
		id = r.pick(st, a)
	}
	if st.answers {
		var hit bool
		done, hit = r.lookup(st, a, done)
		if hit {
			return
		}
	}
	// Count one connection from dispatch through the downstream response,
	// including time on the wire, queued work and targets without a pool.
	r.stage(a, id, "network")
	r.outstanding[id]++
	r.later(st.hop[id], func() {
		r.enter(id, a, func(ok bool) {
			r.outstanding[id]--
			done(ok)
		})
	})
}

type cacheKey struct {
	cache, operation string
	object           uint64
	expired          bool
}

type fill struct {
	ready   bool
	pending int
	waiting []func(bool)
}

// At expiry all keys are cold together. A successful fill makes just that
// key available. In-flight lookups can optionally share a single fetch.
func (r *replay) lookup(st *station, a attempt, done func(bool)) (func(bool), bool) {
	if a.op.Kind == model.Write {
		if st.absorbsWrit {
			done(true)
		}
		return done, st.absorbsWrit
	}
	expired := r.plan.Incident == "expiry" && st.id == r.plan.Target && r.clock >= r.start
	key := cacheKey{st.id, a.op.Name, a.key(), expired}
	f := r.cold[key]
	available := !expired || (f != nil && f.ready)
	if available && draw(a.id^st.replayHash^mix(a.number)) < st.hitRatio {
		r.cacheLabel(a, "cache hit")
		done(true)
		return done, true
	}
	r.cacheLabel(a, "cache miss")
	if f != nil && f.pending > 0 && r.plan.Policy.Coalesce {
		r.stage(a, st.id, "shared fill")
		return r.refill(key, f, func(ok bool) { r.stage(a, "", ""); done(ok) })
	}
	return r.refill(key, f, done)
}

func (r *replay) refill(key cacheKey, f *fill, done func(bool)) (func(bool), bool) {
	if f == nil {
		f = &fill{}
		r.cold[key] = f
	}
	if r.measuring() {
		r.result.Misses++
	}
	if f.pending > 0 && r.plan.Policy.Coalesce {
		if r.measuring() {
			r.result.Joined++
		}
		f.waiting = append(f.waiting, done)
		return done, true
	}
	f.pending++
	return func(ok bool) {
		f.pending--
		if key.expired && ok {
			f.ready = true
		}
		done(ok)
		for _, cb := range f.waiting {
			cb(ok)
		}
		f.waiting = nil
	}, false
}
