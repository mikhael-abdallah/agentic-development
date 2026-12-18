package sim

import (
	"errors"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

// Sizing is the entire player input. Prices, traffic, service times and the
// preset belong to the rubric, even when submitted from a modified client.
type Sizing struct {
	Version  int  `json:"version"`
	Practice bool `json:"practice"`
	Workers  int  `json:"workers"`
	Replicas int  `json:"replicas"`
	Slots    int  `json:"slots"`
}

type Grade struct {
	Version int     `json:"version"`
	Monthly int     `json:"monthly"`
	Budget  int     `json:"budget"`
	Passed  bool    `json:"passed"`
	Cases   []Trial `json:"cases"`
}

type Trial struct {
	Name     string   `json:"name"`
	P99      float64  `json:"p99"`
	Arrivals int      `json:"arrivals"`
	Failed   int      `json:"failed"`
	Pending  int      `json:"pending"`
	Rate     float64  `json:"rate"`
	MinRate  float64  `json:"minRate"`
	MaxLoss  float64  `json:"maxLoss"`
	Loss     float64  `json:"loss"`
	Issues   []string `json:"issues"`
}

type loadCase struct {
	name, incident         string
	rate, minRate, maxLoss float64
	seed                   uint64
}

func trials(practice bool) []loadCase {
	if practice {
		return []loadCase{{"Steady", "none", 520, 470, 0, 16}, {"Burst", "surge", 75, 280, 0, 17}, {"Primary down", "outage", 300, 260, 3, 18}}
	}
	return []loadCase{{"Steady", "none", 600, 540, 0, 573}, {"Burst", "surge", 85, 310, 0, 621}, {"Primary down", "outage", 350, 300, 3, 988}}
}

func (s Sizing) valid() bool {
	return s.Version == 1 && s.Workers >= 1 && s.Workers <= 16 && s.Replicas >= 0 && s.Replicas <= 4 && s.Slots >= 1 && s.Slots <= 10
}

func (s Sizing) configure() (model.Scenario, error) {
	if !s.valid() {
		return model.Scenario{}, errors.New("use version 1, 1–16 workers, 0–4 read replicas and 1–10 slots per database")
	}
	for _, d := range model.Scenarios() {
		if d.ID != "url-shortener" {
			continue
		}
		for _, n := range d.Topology.Nodes {
			if n.Service != nil {
				n.Service.Instances = s.Workers
			}
			if n.Database != nil {
				n.Database.Replicas = s.Replicas
				n.Database.PoolSize = s.Slots
			}
		}
		return d, nil
	}
	return model.Scenario{}, errors.New("missing shortener preset")
}

func (test loadCase) score(report Report) Trial {
	c := report.Cohort
	t := Trial{Name: test.name, P99: c.P99, Arrivals: report.Total.Arrivals, Failed: c.Failed, Pending: c.Pending, Rate: report.Total.Rate, MinRate: test.minRate, MaxLoss: test.maxLoss, Issues: []string{}}
	t.Loss = 100
	if t.Arrivals > 0 {
		t.Loss = 100 * float64(c.Failed+c.Pending) / float64(t.Arrivals)
	}
	if c.Completed == 0 || t.P99 > 200 {
		t.Issues = append(t.Issues, "p99")
	}
	if t.Loss > t.MaxLoss {
		t.Issues = append(t.Issues, "loss")
	}
	if t.Rate < t.MinRate {
		t.Issues = append(t.Issues, "throughput")
	}
	return t
}

// GradeShortener runs three fixed, bounded replays on a fresh preset.
func GradeShortener(s Sizing) (Grade, error) {
	d, err := s.configure()
	if err != nil {
		return Grade{}, err
	}
	bill := 60 + 30*s.Workers + (1+s.Replicas)*(80+10*s.Slots)
	g := Grade{Version: 1, Monthly: bill, Budget: 600, Passed: bill <= 600}
	for _, test := range trials(s.Practice) {
		w := d.Workload
		w.Seed, w.Duration, w.RateRPS = test.seed, 10000, test.rate
		p := Plan{Incident: test.incident, Target: "db", Start: 25, End: 60, DrainMS: 2000, Policy: Policy{Shards: 1}}
		report, err := Replay(d.Topology, w, p)
		if err != nil {
			return Grade{}, err
		}
		t := test.score(report)
		g.Cases = append(g.Cases, t)
		g.Passed = g.Passed && len(t.Issues) == 0
	}
	return g, nil
}
