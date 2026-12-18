package sim_test

import (
	"math"
	"reflect"
	"testing"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/sim"
)

func steadyDrain() sim.Plan {
	return sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 1}, DrainMS: 2000}
}

func TestCohortConservation(t *testing.T) {
	t.Parallel()
	top := chain(1, 50, 4)
	w := load(180, 5)
	w.Duration = 2000
	p := steadyDrain()
	p.Policy = sim.Policy{Retry: "backoff", HedgeMS: 4, Inflight: 9, Shards: 1}
	full := replayOf(t, top, w, p)
	c := full.Cohort
	if c.Completed+c.Failed+c.Pending != full.Total.Arrivals || c.Failed == 0 || c.Completed == 0 || c.Pending != 0 || c.AtHorizon == 0 {
		t.Fatalf("missing or duplicate outcomes %+v %+v", c, full.Total)
	}
	if len(c.Pools) != 1 || c.Pools[0].Rejected == 0 || math.Abs(c.Pools[0].Queue-full.Total.Queue) > 1e-10 || c.Pools[0].Util != full.Total.Util {
		t.Fatalf("pressure %+v does not match the single pool %+v", c.Pools, full.Total)
	}
	if full.Retries == 0 || full.Hedges == 0 || full.Shed == 0 {
		t.Fatal("test needs competing attempts and load shedding")
	}
	p.DrainMS = 0
	original := replayOf(t, top, w, p)
	full.Cohort = nil
	if !reflect.DeepEqual(full, original) {
		t.Fatal("draining changed a historical counter or interval")
	}
}

func TestDrainCountsUnfinishedWork(t *testing.T) {
	t.Parallel()
	p := steadyDrain()
	w := load(250, 12)
	w.Duration = 1000
	w.WarmupFraction = 0
	top := chain(1, 20, 0)
	p.DrainMS = 1
	short := replayOf(t, top, w, p)
	c := short.Cohort
	if c.Pending == 0 || c.Completed+c.Pending != short.Total.Arrivals || c.AtHorizon != short.Total.Arrivals-short.Total.Completed {
		t.Fatalf("unaccounted arrivals %+v %+v", c, short.Total)
	}
	p.DrainMS = 10000
	long := replayOf(t, top, w, p)
	if long.Cohort.Pending != 0 || long.Cohort.P99 <= short.Total.P99 || long.Cohort.AtHorizon != c.AtHorizon {
		t.Fatalf("tail not recovered %+v", long.Cohort)
	}
	for _, ms := range []int{-1, 10001} {
		p.DrainMS = ms
		if _, err := sim.Replay(top, w, p); err == nil {
			t.Errorf("accepted %d ms", ms)
		}
	}
}

// Erlang C for a single FIFO with c exponential servers. Compute the
// normalization directly, independent of either simulation path.
func expectedMS(servers int, rho float64) float64 {
	offered := float64(servers) * rho
	term, sum := 1.0, 0.0
	for i := 1; i <= servers; i++ {
		sum += term
		term *= offered / float64(i)
	}
	tail := term / (1 - rho)
	waitProbability := tail / (sum + tail)
	return 5 * (1 + waitProbability/(float64(servers)-offered))
}

func TestReplayMatchesAnalyticalQueues(t *testing.T) {
	t.Parallel()
	for _, servers := range []int{1, 3} {
		for _, rho := range []float64{0.4, 0.75} {
			verifyQueue(t, servers, rho)
		}
	}
}

func verifyQueue(t *testing.T, servers int, rho float64) {
	t.Helper()
	var response, occupancy, implied, standard float64
	top := chain(servers, 5, 0)
	const seeds = 4
	for seed := uint64(1); seed <= seeds; seed++ {
		w := load(rho*200*float64(servers), seed)
		w.Duration = 80000
		run := replayOf(t, top, w, steadyDrain())
		if run.Cohort.Completed != run.Total.Arrivals || run.Cohort.Pending != 0 || run.Cohort.Failed != 0 {
			t.Fatal("expected lossless stationary run")
		}
		response += run.Cohort.Mean
		// Integrals include warmup work still in service and exclude drain time.
		// Compare with the arrival cohort over a long, stable window to bound
		// those two boundary effects without using the same estimator twice.
		occupancy += run.Total.Queue + float64(servers)*run.Total.Util/100
		implied += float64(run.Total.Arrivals) / run.Total.Time * run.Cohort.Mean / 1000
		base, err := sim.Run(top, w)
		if err != nil {
			t.Fatal(err)
		}
		standard += float64(base.Latency.Mean) / 1e6
	}
	want := expectedMS(servers, rho)
	for name, mean := range map[string]float64{"replay": response / seeds, "run": standard / seeds} {
		if math.Abs(mean/want-1) > 0.1 {
			t.Errorf("%s M/M/%d at %.2f got %.3f ms, want %.3f", name, servers, rho, mean, want)
		}
	}
	if math.Abs(occupancy/implied-1) > 0.02 {
		t.Errorf("Little's law L=%.3f vs lambda W=%.3f", occupancy/seeds, implied/seeds)
	}
}
