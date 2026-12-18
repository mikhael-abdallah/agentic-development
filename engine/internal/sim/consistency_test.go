package sim_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/sim"
)

func registerPlan() sim.ConsistencyPlan {
	return sim.ConsistencyPlan{Copies: 3, Read: 1, Write: 1, Lag: 50, ReadAt: 10, Cut: 30, Election: 20, Repair: 200, Timeout: 120, Fault: "none"}
}

func observeRegister(t *testing.T, p sim.ConsistencyPlan) sim.ConsistencyReport {
	t.Helper()
	got, err := sim.CheckConsistency(p)
	if err != nil {
		t.Fatal(err)
	}
	for i, e := range got.Events {
		if i > 0 && got.Events[i-1].At > e.At {
			t.Fatal("time went backwards")
		}
	}
	return got
}

func TestReadGuarantees(t *testing.T) {
	t.Parallel()
	p := registerPlan()
	got := observeRegister(t, p)
	if got.Stale != 2 || got.Ack != 0 || got.Unavailable != 0 || got.Events[len(got.Events)-1].Values[2] != 1 {
		t.Fatalf("%+v", got)
	}
	p.Session = true
	own := observeRegister(t, p)
	if own.Stale != 1 || !strings.Contains(own.Events[len(own.Events)-1].Label, "90 ms wait") {
		t.Fatalf("%+v", own)
	}
	p.Write = 2
	p.Read = 2
	p.ReadAt = 50
	quorum := observeRegister(t, p)
	if quorum.Ack != 50 || quorum.Stale != 0 {
		t.Fatalf("%+v", quorum)
	}
	p.Write = 3
	p.ReadAt = 100
	p.Read = 1
	if sync := observeRegister(t, p); sync.Ack != 100 || sync.Stale != 0 {
		t.Fatalf("%+v", sync)
	}
	p.Timeout = 90
	if late := observeRegister(t, p); late.Ack != -1 || late.Stale != 0 {
		t.Fatalf("%+v", late)
	}
}

func TestPartitionAndFencing(t *testing.T) {
	t.Parallel()
	p := registerPlan()
	p.Fault = "partition"
	p.Session = true
	unsafe := observeRegister(t, p)
	if !unsafe.Lost || unsafe.Stale != 2 || unsafe.Unavailable != 2 {
		t.Fatalf("%+v", unsafe)
	}
	if !reflect.DeepEqual(unsafe, observeRegister(t, p)) {
		t.Fatal("replay differs")
	}
	if !strings.Contains(unsafe.Events[4].Label, "rejects isolated") {
		t.Fatalf("%+v", unsafe)
	}
	last := unsafe.Events[len(unsafe.Events)-1]
	if last.Term != 2 || last.Leader != 2 || !reflect.DeepEqual(last.Values, []int{0, 0, 0}) {
		t.Fatalf("%+v", last)
	}
	p.Write = 2
	if pending := observeRegister(t, p); pending.Lost || pending.Ack != -1 {
		t.Fatalf("%+v", pending)
	}
	p.Cut = 50
	safe := observeRegister(t, p)
	last = safe.Events[len(safe.Events)-1]
	if safe.Lost || safe.Ack != 50 || !reflect.DeepEqual(last.Values, []int{1, 1, 1}) {
		t.Fatalf("%+v", safe)
	}
}

func TestRecoveryWithoutMajority(t *testing.T) {
	t.Parallel()
	p := registerPlan()
	p.Fault = "crash"
	p.Copies = 2
	p.Read = 2
	p.ReadAt = 40
	noLeader := observeRegister(t, p)
	if noLeader.Lost || noLeader.Unavailable != 3 || noLeader.Events[len(noLeader.Events)-1].Leader != 1 {
		t.Fatalf("%+v", noLeader)
	}
	p.Election = 500
	p.Timeout = 500
	if repaired := observeRegister(t, p); repaired.Unavailable != 0 || repaired.Lost || repaired.Stale != 0 {
		t.Fatalf("%+v", repaired)
	}
}

func TestConsistencyBounds(t *testing.T) {
	t.Parallel()
	for _, bad := range []func(*sim.ConsistencyPlan){
		func(p *sim.ConsistencyPlan) { p.Read = 4 }, func(p *sim.ConsistencyPlan) { p.Write = 0 },
		func(p *sim.ConsistencyPlan) { p.Fault = "glitch" }, func(p *sim.ConsistencyPlan) { p.Repair = p.Cut },
		func(p *sim.ConsistencyPlan) { p.Lag = 60001 }, func(p *sim.ConsistencyPlan) { p.Copies = 34 },
	} {
		p := registerPlan()
		bad(&p)
		if _, err := sim.CheckConsistency(p); err == nil {
			t.Errorf("accepted %+v", p)
		}
	}
}
