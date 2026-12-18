package sim

import (
	"cmp"
	"errors"
	"fmt"
	"slices"
)

// ConsistencyPlan isolates one register on one shard. Copies includes the
// primary. All delays are simulated milliseconds.
type ConsistencyPlan struct {
	Copies   int    `json:"copies"`
	Read     int    `json:"read"`
	Write    int    `json:"write"`
	Lag      int    `json:"lag"`
	ReadAt   int    `json:"readAt"`
	Fault    string `json:"fault"`
	Cut      int    `json:"cut"`
	Election int    `json:"election"`
	Repair   int    `json:"repair"`
	Timeout  int    `json:"timeout"`
	Session  bool   `json:"session"`
}

type ReplicaEvent struct {
	At     int    `json:"at"`
	Label  string `json:"label"`
	Term   int    `json:"term"`
	Leader int    `json:"leader"`
	Values []int  `json:"values"`
}

type ConsistencyReport struct {
	Ack         int            `json:"ack"`
	Stale       int            `json:"stale"`
	Unavailable int            `json:"unavailable"`
	Lost        bool           `json:"lost"`
	Events      []ReplicaEvent `json:"events"`
}

func (p ConsistencyPlan) validate() error {
	if p.Copies < 1 || p.Copies > 33 || p.Read < 1 || p.Write < 1 || max(p.Read, p.Write) > p.Copies {
		return errors.New("choose 1–33 copies and read/write quorums between 1 and the copy count")
	}
	if !slices.Contains([]string{"none", "crash", "partition"}, p.Fault) {
		return errors.New("unknown consistency incident")
	}
	if min(p.Lag, p.ReadAt) < 0 || min(p.Cut, p.Election, p.Timeout) < 1 || p.Repair <= p.Cut ||
		max(p.Lag, p.ReadAt, p.Cut, p.Election, p.Timeout, p.Repair) > 60000 {
		return errors.New("use 0–60000 ms, positive cut, election and timeout, and repair after cut")
	}
	return nil
}

type register struct {
	plan   ConsistencyPlan
	report ConsistencyReport
	state  ReplicaEvent
}

func (r *register) log(at int, label string) {
	s := r.state
	s.At, s.Label, s.Values = at, label, slices.Clone(s.Values)
	r.report.Events = append(r.report.Events, s)
}

// A write becomes visible only after W deliveries. A cut aborts outstanding
// propagation. Delivery wins ties with a deadline or a fault.
func (r *register) write() {
	p := r.plan
	deadline := p.Timeout
	if p.Fault != "none" {
		deadline = min(deadline, p.Cut)
	}
	r.report.Ack = -1
	r.log(0, "Alice writes k = v1 on N1")
	for i := range p.Copies {
		at := i * p.Lag
		if p.Fault != "none" && at > p.Cut {
			break
		}
		if i+1 <= p.Write && at > deadline {
			break
		}
		if i+1 < p.Write {
			r.log(at, fmt.Sprintf("N%d staged v1 · %d/%d", i+1, i+1, p.Write))
		} else if i+1 == p.Write {
			r.report.Ack = at
			for j := range p.Write {
				r.state.Values[j] = 1
			}
			r.log(at, fmt.Sprintf("Write acknowledged · W = %d", p.Write))
		} else {
			r.state.Values[i] = 1
			r.log(at, fmt.Sprintf("N%d applies v1", i+1))
		}
	}
	if r.report.Ack < 0 {
		r.log(deadline, "Write aborted before acknowledgement")
	}
}

func (r *register) elect(at int) {
	if r.plan.Copies-1 <= r.plan.Copies/2 {
		r.log(at, "No voting majority · no new leader")
		return
	}
	r.state.Term++
	// Only the connected majority votes. Promote its freshest survivor.
	leader := 1
	for i, v := range r.state.Values[1:] {
		if v > r.state.Values[leader] {
			leader = i + 1
		}
	}
	r.state.Leader = leader + 1
	r.report.Lost = r.report.Ack >= 0 && r.state.Values[leader] == 0
	r.log(at, fmt.Sprintf("N%d elected · former leader fenced", leader+1))
}

func (r *register) fault() {
	p := r.plan
	r.state.Leader = 0
	r.log(p.Cut, "N1 "+p.Fault+" · offline to clients")
	if p.Fault == "partition" {
		r.log(p.Cut, "N1 rejects isolated write · fenced")
	}
	if p.Cut+p.Election < p.Repair {
		r.elect(p.Cut + p.Election)
	}
	if r.state.Leader == 0 {
		r.state.Leader = 1
	}
	v := r.state.Values[r.state.Leader-1]
	for i := range r.state.Values {
		r.state.Values[i] = v
	}
	r.log(p.Repair, "Link restored · all copies follow current leader")
}

// The client probes from the last follower back towards N1. The highest
// committed version among R reachable responses wins.
func (p ConsistencyPlan) read(s ReplicaEvent) (int, bool) {
	online := len(s.Values)
	if p.Fault != "none" && s.At >= p.Cut && s.At < p.Repair {
		online--
	}
	if online < p.Read {
		return 0, false
	}
	return slices.Max(s.Values[len(s.Values)-p.Read:]), true
}

func (r *register) canServe(s ReplicaEvent, own bool) (int, bool) {
	v, ok := r.plan.read(s)
	return v, ok && (!own || v != 0 || !r.plan.Session)
}

func (r *register) probe(history []ReplicaEvent, at int, alice bool) {
	user := "Bob"
	if alice {
		user = "Alice"
	}
	required := r.report.Ack >= 0 && r.report.Ack <= at
	deadline := at + r.plan.Timeout
	for i, s := range history {
		if s.At > deadline {
			break
		}
		// A read sees the final state at any one timestamp.
		when := max(at, s.At)
		if i+1 < len(history) && history[i+1].At <= when {
			continue
		}
		v, ok := r.canServe(s, required && alice)
		if !ok {
			continue
		}
		label := fmt.Sprintf("%s reads k → v%d · %d ms wait", user, v, when-at)
		if required && v == 0 {
			r.report.Stale++
			label += " · stale"
		}
		r.observeRead(s, when, label)
		return
	}
	r.report.Unavailable++
	pos, _ := slices.BinarySearchFunc(history, deadline+1, func(e ReplicaEvent, t int) int { return cmp.Compare(e.At, t) })
	r.observeRead(history[pos-1], deadline, user+" read timed out")
}

func (r *register) observeRead(state ReplicaEvent, at int, label string) {
	state.At, state.Label = at, label
	r.report.Events = append(r.report.Events, state)
}

// CheckConsistency replays a write, two client reads and recovery probes.
func CheckConsistency(p ConsistencyPlan) (ConsistencyReport, error) {
	if err := p.validate(); err != nil {
		return ConsistencyReport{}, err
	}
	r := register{plan: p, state: ReplicaEvent{Term: 1, Leader: 1, Values: make([]int, p.Copies)}}
	r.write()
	if p.Fault != "none" {
		r.fault()
	}
	history := r.report.Events
	r.probe(history, p.ReadAt, true)
	r.probe(history, p.ReadAt, false)
	if p.Fault != "none" {
		r.probe(history, min(p.Cut+p.Election, p.Repair-1), false)
		r.probe(history, p.Repair, true)
	}
	slices.SortStableFunc(r.report.Events, func(a, b ReplicaEvent) int { return cmp.Compare(a.At, b.At) })
	return r.report, nil
}
