package sim

import (
	"reflect"
	"slices"
	"testing"
)

func grade(t *testing.T, s Sizing) Grade {
	t.Helper()
	g, err := GradeShortener(s)
	if err != nil {
		t.Fatal(err)
	}
	return g
}

func TestShortenerReferenceDesign(t *testing.T) {
	s := Sizing{Version: 1, Workers: 9, Replicas: 1, Slots: 5}
	g := grade(t, s)
	if !g.Passed || len(g.Cases) != 3 || g.Monthly != 590 || g.Budget != 600 || !reflect.DeepEqual(g, grade(t, s)) {
		t.Fatal(g)
	}
	s.Practice = true
	p := grade(t, s)
	if !p.Passed || len(p.Cases) != 3 || reflect.DeepEqual(g, p) {
		t.Fatal(p)
	}
}

func TestShortenerInsufficientCapacityAndBudget(t *testing.T) {
	s := Sizing{Version: 1, Workers: 4, Replicas: 1, Slots: 2}
	g := grade(t, s)
	if g.Passed || !slices.Contains(g.Cases[1].Issues, "p99") || !slices.Contains(g.Cases[0].Issues, "throughput") {
		t.Fatal(g)
	}
	s.Workers, s.Replicas, s.Slots = 9, 0, 10
	g = grade(t, s)
	if g.Passed || len(g.Cases[0].Issues) > 0 || !slices.Contains(g.Cases[2].Issues, "loss") {
		t.Fatal(g)
	}
	s.Replicas = 1
	g = grade(t, s)
	if g.Passed || g.Monthly <= g.Budget || len(g.Cases[2].Issues) > 0 {
		t.Fatal(g)
	}
}

func TestShortenerBounds(t *testing.T) {
	for _, s := range []Sizing{{2, false, 1, 1, 1}, {1, false, 0, 0, 1}, {1, false, 17, 1, 1}, {1, false, 1, -1, 1}, {1, false, 1, 5, 1}, {1, false, 1, 1, 0}, {1, false, 1, 1, 11}} {
		if _, err := GradeShortener(s); err == nil {
			t.Fatal(s)
		}
	}
}

func TestScoreCountsPendingAndIncludesBoundaries(t *testing.T) {
	challenge := loadCase{minRate: 5, maxLoss: 3}
	r := Report{Total: Frame{Arrivals: 100, Rate: 5}, Cohort: &Cohort{Completed: 97, P99: 200, Pending: 1, Failed: 2}}
	if trial := challenge.score(r); trial.Loss != 3 || len(trial.Issues) != 0 {
		t.Fatal(trial)
	}
	r.Cohort.Pending++
	r.Cohort.Completed--
	if trial := challenge.score(r); trial.Loss != 4 || !slices.Equal(trial.Issues, []string{"loss"}) {
		t.Fatal(trial)
	}
	if trial := challenge.score(Report{Cohort: &Cohort{}}); len(trial.Issues) != 3 {
		t.Fatal(trial)
	}
}
