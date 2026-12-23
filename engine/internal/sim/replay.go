package sim

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

// Plan is opt-in. A normal Run retains its original streams and drain contract.
type Plan struct {
	TraceRequest uint64 `json:"traceRequest,omitempty"`
	DrainMS      int    `json:"drainMs,omitempty"`
	Incident     string `json:"incident"`
	Target       string `json:"target"`
	Start        int    `json:"start"`
	End          int    `json:"end"`
	Policy       Policy `json:"policy"`
}

type Policy struct {
	Uniform  bool   `json:"uniform,omitempty"`
	Balance  string `json:"balance"`
	Retry    string `json:"retry"`
	Breaker  bool   `json:"breaker"`
	Coalesce bool   `json:"coalesce"`
	HedgeMS  int    `json:"hedgeMs"`
	Inflight int    `json:"inflight"`
	Shards   int    `json:"shards"`
}

const intervals = 40

type Frame struct {
	Time      float64 `json:"time"`
	Arrivals  int     `json:"arrivals"`
	Completed int     `json:"completed"`
	Failed    int     `json:"failed"`
	P50       float64 `json:"p50"`
	P95       float64 `json:"p95"`
	P99       float64 `json:"p99"`
	Rate      float64 `json:"rate"`
	Util      float64 `json:"util"`
	Queue     float64 `json:"queue"`
}

type Report struct {
	Endpoints map[string]*EndpointStats `json:"endpoints,omitempty"`

	// QueueArrivals includes warmup, matching the window of Queues.
	QueueArrivals int `json:"queueArrivals,omitempty"`

	Queues     map[string]QueueStats `json:"queues,omitempty"`
	P99Request uint64                `json:"p99Request,omitempty"`
	Trace      *Trace                `json:"trace,omitempty"`
	Cohort     *Cohort               `json:"cohort,omitempty"`
	Frames     []Frame               `json:"frames"`
	Total      Frame                 `json:"total"`
	Attempts   int                   `json:"attempts"`
	Hedges     int                   `json:"hedges"`
	Retries    int                   `json:"retries"`
	Blocked    int                   `json:"blocked"`
	Shed       int                   `json:"shed"`
	Misses     int                   `json:"misses"`
	Joined     int                   `json:"joined"`
	Calls      map[string]int        `json:"calls"`
}

type replay struct {
	candidates []candidate
	samples    []time.Duration
	*engine
	plan                   Plan
	start, end             time.Duration
	pools                  map[string][]*pool
	rings                  map[string][]point
	outstanding            map[string]int
	result                 Report
	cold                   map[cacheKey]*fill
	ordered                []*pool
	times                  [intervals][]time.Duration
	sequence               uint64
	pendingRoots, failures int
	reopen                 time.Duration
	probing                bool
}

func (p Policy) validate() error {
	if p.Shards < 1 || p.Shards > 16 || p.Inflight < 0 || p.Inflight > 100000 || p.HedgeMS < 0 || p.HedgeMS > 5000 {
		return errors.New("use 1–16 shards, 0–100000 in flight and a 0–5000 ms hedge delay")
	}
	if p.Balance == string(model.ByOperation) || p.Balance != "" && p.Balance != "hash" && !model.Algorithm(p.Balance).Valid() {
		return errors.New("unknown balancing strategy")
	}
	if !slices.Contains([]string{"", "immediate", "backoff"}, p.Retry) {
		return errors.New("unknown retry strategy")
	}
	return nil
}

func (p Plan) validate(t model.Topology, w model.Workload) error {
	if p.DrainMS < 0 || p.DrainMS > 10000 {
		return errors.New("use 0–10000 ms for the drain window")
	}
	if p.Start < 0 || p.End > 100 || p.Start >= p.End {
		return errors.New("incident must start before it ends inside the measurement window")
	}
	if err := p.Policy.validate(); err != nil {
		return err
	}
	if w.Duration < 100 || w.Duration > 120000 || w.WarmupFraction > 0.95 || len(t.Nodes) > 64 || len(w.Operations) > 256 {
		return errors.New("replays support 100–120000 ms, up to 95% warmup, 64 components and 256 operations")
	}
	return p.validateKeys(t, w)
}

func (p Plan) validateKeys(t model.Topology, w model.Workload) error {
	for _, op := range w.Operations {
		if len(op.Name) > 256 {
			return errors.New("replay operation names cannot exceed 256 bytes")
		}
	}
	for _, node := range t.Nodes {
		if len(node.ID) > 256 {
			return errors.New("replay component IDs cannot exceed 256 bytes")
		}
		if node.Database != nil && node.Database.Replicas > 32 {
			return errors.New("replays support up to 32 read replicas")
		}
	}
	return p.checkIncident(t, w)
}

func (p Plan) checkIncident(t model.Topology, w model.Workload) error {
	rate := w.RateRPS
	if rate < 0.001 {
		return errors.New("replay needs at least 0.001 RPS")
	}
	switch p.Incident {
	case "surge":
		rate *= 1 + 9*float64(p.End-p.Start)/100*(1-w.WarmupFraction)
	case "none":
	case "slow", "expiry", "outage":
		kind := map[string]model.NodeKind{"slow": model.KindService, "expiry": model.KindCache, "outage": model.KindDatabase}
		node, ok := t.Node(p.Target)
		if !ok || node.Kind != kind[p.Incident] {
			return fmt.Errorf("choose a %s for this incident", kind[p.Incident])
		}
	default:
		return errors.New("unknown incident")
	}
	if rate*w.Duration.Duration().Seconds() > 200000 {
		return errors.New("over 200000 expected requests per replay, reduce the rate or duration")
	}
	return nil
}

// Replay samples costs by request, attempt and station independently of arrival order.
func Replay(t model.Topology, w model.Workload, p Plan) (Report, error) {
	if err := w.Validate(); err != nil {
		return Report{}, err
	}
	if err := p.validate(t, w); err != nil {
		return Report{}, err
	}
	if err := t.Validate(); err != nil {
		return Report{}, err
	}
	e, err := newEngine(t, w)
	if err != nil {
		return Report{}, err
	}
	span := e.horizon - e.measureFrom
	r := &replay{
		engine: e, plan: p, start: e.measureFrom + span*time.Duration(p.Start)/100,
		end: e.measureFrom + span*time.Duration(p.End)/100, pools: map[string][]*pool{},
		cold: map[cacheKey]*fill{}, rings: map[string][]point{}, outstanding: map[string]int{},
		result: Report{Frames: make([]Frame, intervals), Calls: map[string]int{}},
	}
	if p.DrainMS > 0 {
		r.result.Cohort = &Cohort{}
	}
	r.setup(t)
	return r.runReplay()
}

func (r *replay) later(delay time.Duration, fn func()) {
	if delay < 0 || delay >= r.cutoff()-r.clock {
		return
	}
	r.schedule(event{at: r.clock + delay, invoke: fn})
}

func (r *replay) runReplay() (Report, error) {
	r.arrivals()
	for r.pending.Len() > 0 {
		if r.seq > 4000000 || r.pending.Len() > 150000 {
			return Report{}, errors.New("replay event budget exceeded, reduce the rate or duration")
		}
		ev := r.next()
		if ev.at >= r.cutoff() {
			break
		}
		r.clock = ev.at
		ev.invoke()
	}
	for _, s := range r.ordered {
		r.observe(s, r.horizon)
		var sum float64
		for _, busy := range s.busy {
			sum += busy
		}
		r.result.Total.Util = max(r.result.Total.Util, 100*sum/float64(r.horizon-r.measureFrom))
	}
	r.result.Queues = r.queueStats()
	r.finishEndpoints()
	r.aggregate()
	r.finishCohort()
	r.selectTail()
	return r.result, nil
}

func (r *replay) during() bool { return r.clock >= r.start && r.clock < r.end }

// Domain-separate the seed from the counter so adjacent seeds do not
// reuse the same sequence with a one-request offset.
func requestID(sequence, seed uint64) uint64 { return mix(sequence + mix(seed)) }

func (r *replay) arrivals() {
	rng := r.rng.stream(arrivalStream)
	mean := r.arrivalMean
	end := r.horizon
	if r.plan.Incident == "surge" {
		if r.clock < r.start {
			end = r.start
		}
		if r.during() {
			mean /= 10
			end = r.end
		}
	}
	gap := max(time.Nanosecond, exponential(rng, mean))
	if gap >= end-r.clock {
		if end < r.horizon {
			r.later(end-r.clock, r.arrivals)
		}
		return
	}
	r.later(gap, func() {
		r.sequence++
		r.result.QueueArrivals++
		key := requestID(r.sequence, r.rng.seed)
		req := &root{ordinal: r.sequence, at: r.clock, op: r.operation(rng.Float64()), id: key}
		r.arrivals()
		r.offer(req)
	})
}

func (r *replay) index(at time.Duration) int {
	return int((at - r.measureFrom) * intervals / (r.horizon - r.measureFrom))
}

func (r *replay) boundary(i int) time.Duration {
	return r.measureFrom + ((r.horizon-r.measureFrom)*time.Duration(i)+intervals-1)/intervals
}

func (r *replay) observe(s *pool, until time.Duration) {
	until = min(until, r.horizon)
	at := max(s.last, r.measureFrom)
	s.last = until
	for at < until {
		i := r.index(at)
		end := min(until, r.boundary(i+1))
		weight := float64(end - at)
		s.busy[i] += weight * float64(s.active) / float64(s.capacity)
		f := &r.result.Frames[i]
		f.Util = max(f.Util, s.busy[i]*100)
		queued := weight * float64(len(s.local)+len(s.reads)+s.buffered)
		s.waiting += queued
		f.Queue += queued
		at = end
	}
}

func (r *replay) aggregate() {
	seconds := (r.horizon - r.measureFrom).Seconds()
	total := &r.result.Total
	var samples []time.Duration
	for i := range r.result.Frames {
		f := &r.result.Frames[i]
		width := r.boundary(i+1) - r.boundary(i)
		f.summarize(r.times[i], width.Seconds())
		f.Time = r.boundary(i + 1).Seconds()
		samples = append(samples, r.times[i]...)
		total.Arrivals += f.Arrivals
		total.Completed += f.Completed
		total.Failed += f.Failed
		total.Queue += f.Queue / float64(r.horizon-r.measureFrom)
		f.Util, f.Queue = f.Util/float64(width), f.Queue/float64(width)
	}
	total.summarize(samples, seconds)
	total.Time = seconds
}

func (f *Frame) summarize(samples []time.Duration, seconds float64) {
	latency := latencyOf(samples)
	f.P50 = float64(model.MillisOf(latency.P50))
	f.P95 = float64(model.MillisOf(latency.P95))
	f.P99 = float64(model.MillisOf(latency.P99))
	f.Rate = float64(f.Completed) / seconds
}

// A counter-based SplitMix64 finalizer gives independent repeatable marks.
func mix(x uint64) uint64 {
	x += 0x9e3779b97f4a7c15
	x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9
	x = (x ^ (x >> 27)) * 0x94d049bb133111eb
	return x ^ (x >> 31)
}

func draw(x uint64) float64 { return (float64(mix(x)>>12) + 0.5) / math.Exp2(52) }
