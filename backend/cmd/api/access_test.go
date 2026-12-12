package main

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestKeys(t *testing.T) {
	const id = "00000000-0000-0000-0000-000000000001"
	admin, token := strings.Repeat("a", 32), strings.Repeat("b", 32)
	for _, raw := range []string{"{}", "null", `{"bad":"*"}`, fmt.Sprintf(`{"%s":"bad"}`, token)} {
		if _, err := parseKeys(raw); err == nil {
			t.Error("accepted invalid key configuration")
		}
	}
	keys, err := parseKeys(fmt.Sprintf(`{"%s":"*","%s":"%s"}`, admin, token, id))
	if err != nil {
		t.Fatal(err)
	}
	router := authenticatedRouter(nil, keys)
	// Missing date or body is only validated after successful authorization.
	for _, tc := range []struct {
		method, path, key string
		want              int
	}{
		{"GET", "", token, 403}, {"POST", "", token, 403}, {"POST", "", admin, 400},
		{"GET", "/" + id + "/analytics/operations", "", 401},
		{"GET", "/" + id + "/analytics/operations", "invalid", 401},
		{"GET", "/" + id + "/analytics/operations", token, 400},
		{"GET", "/00000000-0000-0000-0000-000000000002/analytics/purchasing", token, 403},
		{"POST", "/00000000-0000-0000-0000-000000000002/imports/service", token, 403},
		{"POST", "/" + id + "/imports/service", token, 415},
	} {
		r := httptest.NewRequest(tc.method, "/api/businesses"+tc.path, nil)
		if tc.key != "" {
			r.Header.Set("Authorization", "Bearer "+tc.key)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%s %s: %d want %d", tc.method, tc.path, w.Code, tc.want)
		}
	}
}
