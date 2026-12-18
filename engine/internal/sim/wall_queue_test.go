package sim

import (
	"math"
	"testing"
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

const (
	wallMean   = 20 * time.Millisecond
	wallWindow = 60 * time.Second
	wallWarmup = wallWindow / 5
)

type scheduledJob struct {
	at, service time.Duration
}

// Pair the real worker and Replay on the same draws. A separate FIFO
// recurrence verifies that the fixture still describes the engine's inputs.
func scheduleFIFO(rate float64, seed uint64) []scheduledJob {
	rng := newStreams(seed).stream(arrivalStream)
	gap := time.Duration(float64(time.Second) / rate)
	var arrivals []scheduledJob
	var at time.Duration
	for {
		at += max(time.Nanosecond, exponential(rng, gap))
		if at >= wallWindow {
			return arrivals
		}
		rng.Float64() // the sole read operation still consumes a draw
		key := requestID(uint64(len(arrivals))+1, seed)
		sample := -math.Log(draw(key ^ mix(1) ^ address("api")))
		arrivals = append(arrivals, scheduledJob{at, time.Duration(sample * float64(wallMean))})
	}
}

type wallPoint struct {
	rate     float64
	seed     uint64
	jobs     []scheduledJob
	count    int
	expected float64
}

func pairedFIFO(tb testing.TB, rate float64, seed uint64) wallPoint {
	tb.Helper()
	top := model.Topology{
		Nodes: []model.Node{
			{ID: "client", Kind: model.KindClient},
			{ID: "api", Kind: model.KindService, Service: &model.ServiceParams{Instances: 1, MeanService: model.MillisOf(wallMean)}},
		},
		Edges: []model.Edge{{From: "client", To: "api"}},
	}
	workload := model.Workload{
		Duration: model.MillisOf(wallWindow), WarmupFraction: 0.2, RateRPS: rate, Seed: seed,
		Operations: []model.Operation{{Name: "read", Kind: model.Read, Share: 1}},
	}
	report, err := Replay(top, workload, Plan{Incident: "none", End: 100, DrainMS: 10000, Policy: Policy{Shards: 1}})
	if err != nil {
		tb.Fatal(err)
	}
	p := wallPoint{rate: rate, seed: seed, jobs: scheduleFIFO(rate, seed), expected: report.Cohort.Mean}
	var finish, sum time.Duration
	for _, j := range p.jobs {
		finish = max(finish, j.at) + j.service
		if j.at >= wallWarmup {
			sum += finish - j.at
			p.count++
		}
	}
	if p.count == 0 || report.Cohort.Completed != p.count || report.Total.Arrivals != p.count ||
		math.Abs(float64(sum)/float64(p.count)/1e6-p.expected) > 0.000001 {
		tb.Fatalf("unpaired FIFO at %g rps on seed %d", rate, seed)
	}
	return p
}

func wallPoints(tb testing.TB) []wallPoint {
	tb.Helper()
	var points []wallPoint
	for _, rate := range []float64{15, 30, 42.5} {
		for seed := uint64(1); seed <= 3; seed++ {
			points = append(points, pairedFIFO(tb, rate, seed))
		}
	}
	return points
}

func TestPairedWorkerSchedules(t *testing.T) {
	t.Parallel()
	wallPoints(t)
}

type workerMeasurement struct{ response, service, lateness time.Duration }

// The producer never waits for a completion. Both scheduler delay and
// queueing count toward response time from the intended arrival.
func workerTrial(jobs []scheduledJob) workerMeasurement {
	fifo := make(chan scheduledJob, len(jobs))
	started := time.Now()
	go func() {
		defer close(fifo)
		for _, j := range jobs {
			time.Sleep(time.Until(started.Add(j.at)))
			fifo <- j
		}
	}()
	var m workerMeasurement
	for j := range fifo {
		begin := time.Now()
		time.Sleep(j.service)
		end := time.Now()
		if j.at >= wallWarmup {
			m.response += end.Sub(started) - j.at
			m.service += end.Sub(begin)
			m.lateness += end.Sub(begin) - j.service
		}
	}
	return m
}

// Run explicitly with -bench '^BenchmarkWallQueue$' -benchtime=1x -v.
// Each iteration takes about a minute. Wall time is never a CI threshold.
func BenchmarkWallQueue(b *testing.B) {
	points := wallPoints(b)
	for b.Loop() {
		results := make([]chan workerMeasurement, len(points))
		for i, p := range points {
			results[i] = make(chan workerMeasurement, 1)
			go func() { results[i] <- workerTrial(p.jobs) }()
		}
		b.Log("rps,seed,arrivals,replay_ms,wall_ms,service_ms,oversleep_ms")
		for i, p := range points {
			m := <-results[i]
			avg := func(d time.Duration) float64 { return float64(d) / float64(p.count) / 1e6 }
			b.Logf("%g,%d,%d,%.4f,%.4f,%.4f,%.4f", p.rate, p.seed, p.count, p.expected, avg(m.response), avg(m.service), avg(m.lateness))
		}
	}
}
