package api_test

import (
	"net/http"
	"testing"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/sim"
)

func TestChallengeRejectsTampering(t *testing.T) {
	const key = `"challenge":{"version":1,"workers":8,"replicas":2,"slots":2}`
	for _, extra := range []string{`"consistency":{}`, `"workload":{"rateRps":1}`, `"experiment":{}`, `"monthly":0`, `"topology":{"nodes":[{}]}`} {
		if r := post(t, "{"+key+","+extra+"}"); r.Code != http.StatusBadRequest {
			t.Fatal(extra, r.Code)
		}
	}
	if r := post(t, `{"challenge":{}}`); r.Code != http.StatusBadRequest {
		t.Fatal(r.Code)
	}
	r := post(t, "{"+key+"}")
	var g sim.Grade
	decodeInto(t, r, &g)
	if r.Code != http.StatusOK || !g.Passed || g.Monthly != 600 {
		t.Fatal(r.Code, g)
	}
}
