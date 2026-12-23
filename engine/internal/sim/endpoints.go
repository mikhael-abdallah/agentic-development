package sim

import (
	"fmt"
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

// A named route selects a service pool before any replica balancing.
// A strategy override must never send checkout to a catalog worker.
func bindRoutes(stations map[string]*station, w model.Workload) error {
	for _, st := range stations {
		if st.algorithm != model.ByOperation {
			continue
		}
		st.routes = make(map[string]string)
		for _, id := range st.next {
			for name := range stations[id].perCall {
				if _, exists := st.routes[name]; exists {
					return fmt.Errorf("%w: %q has multiple targets for %q", ErrFanOut, st.id, name)
				}
				st.routes[name] = id
			}
		}
		for _, op := range w.Operations {
			if _, ok := st.routes[op.Name]; !ok {
				return fmt.Errorf("%w: %q needs a service endpoint for %q", ErrNoTargets, st.id, op.Name)
			}
		}
	}
	return nil
}

// EndpointStats follows requests offered in the measurement window until the
// horizon, excluding warmup and drain. A queued response is an acknowledgement.
type EndpointStats struct {
	times     []time.Duration
	Arrivals  int     `json:"arrivals"`
	Completed int     `json:"completed"`
	Failed    int     `json:"failed"`
	P99       float64 `json:"p99"`
}

func (r *replay) endpoint(name string) *EndpointStats {
	if r.result.Endpoints == nil {
		r.result.Endpoints = make(map[string]*EndpointStats)
	}
	if r.result.Endpoints[name] == nil {
		r.result.Endpoints[name] = &EndpointStats{}
	}
	return r.result.Endpoints[name]
}

func (r *replay) endpointResult(q *root, ok bool) {
	if q.at < r.measureFrom || !r.measuring() {
		return
	}
	s := r.endpoint(q.op.Name)
	if !ok {
		s.Failed++
		return
	}
	s.Completed++
	s.times = append(s.times, r.clock-q.at)
}

func (r *replay) finishEndpoints() {
	for _, s := range r.result.Endpoints {
		s.P99 = float64(model.MillisOf(latencyOf(s.times).P99))
		s.times = nil
	}
}
