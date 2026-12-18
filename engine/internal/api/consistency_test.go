package api_test

import (
	"net/http"
	"testing"
)

func TestConsistencyRoute(t *testing.T) {
	t.Parallel()
	const plan = `"consistency":{"copies":3,"write":1,"read":1,"lag":50,"readAt":10,"fault":"none","cut":30,"election":10,"repair":200,"timeout":90}`
	r := post(t, "{"+plan+"}")
	var result struct {
		Stale int `json:"stale"`
	}
	decodeInto(t, r, &result)
	if r.Code != http.StatusOK || result.Stale != 2 {
		t.Fatalf("response %s", r.Body)
	}
	for _, body := range []string{`{"consistency":{}}`, "{" + plan + `,"experiment":{}}`, "{" + plan + `,"workload":{"seed":4}}`} {
		if got := post(t, body); got.Code != http.StatusBadRequest {
			t.Fatalf("%s: %d", body, got.Code)
		}
	}
}
