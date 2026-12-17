package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestSessionLifecycleWithPostgres(t *testing.T) {
	_, company, other := salesFixture(t)
	t.Setenv("CRONA_ENV", "production")
	pool, err := pgxpool.New(t.Context(), os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	scope := strings.TrimPrefix(company, "/api/businesses/")
	key := strings.Repeat("b", 48)
	keys, err := parseKeys(fmt.Sprintf(`{"%s":"%s"}`, key, scope))
	if err != nil {
		t.Fatal(err)
	}
	handler := serviceHandler(authenticatedRouter(pool, keys), pool, keys)
	var cookie *http.Cookie
	check := func(method, path, token string, csrf bool, want int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest(method, path, nil)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if csrf {
			r.Header.Set("X-Crona-Request", "1")
		}
		handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body)
		}
		if strings.Contains(w.Body.String(), key) {
			t.Fatal("exposed credential")
		}
		return w
	}
	check("GET", "/api/ready", "", false, 204)
	check("POST", "/api/session", key, false, 403)
	login := check("POST", "/api/session", key, true, 200)
	cookie = login.Result().Cookies()[0]
	if !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode || !strings.HasPrefix(cookie.Name, "__Host-") {
		t.Fatal("cookie protections")
	}
	hash := sha256.Sum256([]byte(cookie.Value))
	defer pool.Exec(context.Background(), "DELETE FROM web_sessions WHERE token_hash=$1", hash[:])
	check("GET", "/api/session", "", false, 200)
	check("GET", company+"/imports", "", false, 200)
	check("GET", other+"/imports", "", false, 403)
	check("GET", "/api/metrics", "", false, 403)
	check("POST", company+"/receipts", "", false, 403)
	check("POST", company+"/receipts", "", true, 400)
	check("POST", company+"/imports/receipts/preview", "", false, 403)
	check("POST", other+"/imports/receipts/preview", "", true, 403)
	check("POST", company+"/imports/receipts/preview", "", true, 415)
	check("GET", company+"/imports", "wrong", false, 401)
	keys[sha256.Sum256([]byte(key))] = "*"
	check("GET", "/api/session", "", false, 401)
	keys[sha256.Sum256([]byte(key))] = scope
	check("DELETE", "/api/session", "", true, 204)
	check("GET", "/api/session", "", false, 401)
}

func TestImportHistoryWithPostgres(t *testing.T) {
	r, cafe, other := salesFixture(t)
	const data = `[{"source_id":"gate","external_id":"a","observed_at":"2025-01-01T10:00:00Z","visitors":3}]`
	loadRows(t, r, cafe+"/imports/visitors", data, 1, 0)
	loadRows(t, r, cafe+"/imports/visitors", data, 0, 1)
	conflict := strings.Replace(data, `"visitors":3`, `"visitors":5`, 1)
	if w := batch(r, cafe+"/imports/visitors", "application/json", conflict); w.Code != 409 {
		t.Fatal("missing conflict")
	}
	type row struct {
		Kind               string
		Received, Inserted int
	}
	rows := readReport[[]row](t, r, cafe+"/imports")
	if len(rows) != 2 || rows[0].Inserted != 0 || rows[1].Inserted != 1 || rows[0].Kind != "visitors" || rows[0].Received != 1 {
		t.Fatal(rows)
	}
	if len(readReport[[]row](t, r, other+"/imports")) != 0 {
		t.Fatal("cross-company data")
	}
}
