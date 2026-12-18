package sim

import (
	"maps"
	"slices"
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

// Cohort follows logical arrivals in [warmup, horizon) for a bounded drain.
// Unlike a Frame, it never counts a completion from a warmup arrival.
// Completed + Failed + Pending equals Total.Arrivals, even under shedding.
type Cohort struct {
	Completed int        `json:"completed"`
	Failed    int        `json:"failed"`
	Pending   int        `json:"pending"`
	AtHorizon int        `json:"pendingAtHorizon"`
	Mean      float64    `json:"meanMs"`
	P99       float64    `json:"p99Ms"`
	Pools     []Pressure `json:"pools"`
}

// Pressure describes a component during measurement only. Utilization reports
// the busiest pool so a hot shard cannot disappear in a cluster-wide mean.
type Pressure struct {
	ID       string  `json:"id"`
	Util     float64 `json:"util"`
	Queue    float64 `json:"queue"`
	Rejected int     `json:"rejected"`
}

func (r *replay) measuring() bool { return r.clock >= r.measureFrom && r.clock < r.horizon }

func (r *replay) cutoff() time.Duration {
	return r.horizon + time.Duration(r.plan.DrainMS)*time.Millisecond
}

func (r *replay) outcome(q *root, ok bool) {
	c := r.result.Cohort
	if c == nil || q.at < r.measureFrom {
		return
	}
	if r.clock >= r.horizon {
		c.AtHorizon++
	}
	if !ok {
		c.Failed++
		return
	}
	r.samples = append(r.samples, r.clock-q.at)
}

func (r *replay) finishCohort() {
	c := r.result.Cohort
	if c == nil {
		return
	}
	c.Completed = len(r.samples)
	c.Pending = r.result.Total.Arrivals - c.Completed - c.Failed
	c.AtHorizon += c.Pending
	lat := latencyOf(r.samples)
	c.Mean = float64(model.MillisOf(lat.Mean))
	c.P99 = float64(model.MillisOf(lat.P99))
	window := float64(r.horizon - r.measureFrom)
	for _, id := range slices.Sorted(maps.Keys(r.pools)) {
		point := Pressure{ID: id}
		for _, s := range r.pools[id] {
			point.Rejected += s.rejected
			point.Queue += s.waiting / window
			var sum float64
			for _, busy := range s.busy {
				sum += busy
			}
			point.Util = max(point.Util, 100*sum/window)
		}
		c.Pools = append(c.Pools, point)
	}
}
