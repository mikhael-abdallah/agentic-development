package sim

import (
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

// Trace follows exactly one logical arrival by ordinal, shared by a paired
// replay. The ordinal counts warmup arrivals as well. Offset and duration
// are relative to that arrival, including work after a hedge wins.
type Trace struct {
	Request   uint64  `json:"request"`
	Operation string  `json:"operation"`
	Outcome   string  `json:"outcome"`
	Elapsed   float64 `json:"elapsedMs"`
	Winner    uint64  `json:"winner"`
	Spans     []Span  `json:"spans"`
	Truncated bool    `json:"truncated"`
}

type Span struct {
	Attempt   uint64  `json:"attempt"`
	Component string  `json:"component"`
	Phase     string  `json:"phase"`
	Offset    float64 `json:"offsetMs"`
	Duration  float64 `json:"durationMs"`
	Open      bool    `json:"open"`
}

type candidate struct {
	latency time.Duration
	ordinal uint64
}

func (r *replay) selectTail() {
	for _, sample := range r.candidates {
		if float64(model.MillisOf(sample.latency)) != r.result.Total.P99 {
			continue
		}
		if r.result.P99Request == 0 || sample.ordinal < r.result.P99Request {
			r.result.P99Request = sample.ordinal
		}
	}
}

func (r *replay) beginTrace(q *root) {
	if q.ordinal == 0 || r.plan.TraceRequest != q.ordinal {
		return
	}
	q.trace = &Trace{
		Request: q.ordinal, Operation: q.op.Name, Outcome: "pending", Spans: []Span{},
		Elapsed: float64(model.MillisOf(r.cutoff() - q.at)),
	}
	r.result.Trace = q.trace
}

func (r *replay) finishTrace(q *root, ok bool) {
	if q.trace == nil {
		return
	}
	q.trace.Outcome = "failed"
	if ok {
		q.trace.Outcome = "completed"
	}
	q.trace.Elapsed = float64(model.MillisOf(r.clock - q.at))
}

// A replay follows one destination at a hop. Attempts can overlap, stages
// within the same attempt cannot. A span stays open at the observation cutoff.
func (r *replay) stage(a attempt, id, phase string) {
	if a.trace == nil {
		return
	}
	elapsed := float64(model.MillisOf(r.clock - a.at))
	t := a.trace
	for i := len(t.Spans) - 1; i >= 0; i-- {
		last := &t.Spans[i]
		if last.Attempt == a.number && last.Open {
			last.Duration = elapsed - last.Offset
			last.Open = false
			break
		}
	}
	if phase == "" {
		return
	}
	if len(t.Spans) >= 256 {
		t.Truncated = true
		return
	}
	t.Spans = append(t.Spans, Span{
		Component: id, Phase: phase, Attempt: a.number,
		Offset: elapsed, Duration: float64(model.MillisOf(r.cutoff() - r.clock)), Open: true,
	})
}

func (r *replay) cacheLabel(a attempt, label string) {
	if a.trace == nil {
		return
	}
	for i := len(a.trace.Spans) - 1; i >= 0; i-- {
		span := &a.trace.Spans[i]
		if span.Attempt == a.number && span.Open {
			span.Phase = label
			return
		}
	}
}
