package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func request(router http.Handler, method, path, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	router.ServeHTTP(w, r)
	return w
}

func TestSalesValidation(t *testing.T) {
	router := newRouter(nil)
	const base = "/api/businesses/00000000-0000-0000-0000-000000000001"
	for _, tc := range []struct{ method, path, body string }{
		{"POST", "/api/businesses", `{"name":"Кафе\u0007Тест"}`},
		{"GET", "/api/businesses/invalid/analytics/daily?date=2026-12-09", ""},
		{"GET", base + "/analytics/daily", ""},
		{"GET", base + "/analytics/daily?date=2026-02-30", ""},
		{"POST", base + "/receipts", `{"external_id":"a","sold_at":"2026-12-09T12:00:00Z","amount_kopecks":0}`},
		{"POST", base + "/receipts", `{"external_id":"a","amount_kopecks":50}`},
		{"POST", base + "/receipts", `{"external_id":" ","sold_at":"2026-12-09T12:00:00Z","amount_kopecks":50}`},
		{"POST", base + "/receipts", `{"external_id":"a","sold_at":"2026-12-09T12:00:00Z","amount_kopecks":50} {}`},
	} {
		if w := request(router, tc.method, tc.path, tc.body); w.Code != http.StatusBadRequest {
			t.Errorf("%s %s %s: got %d, want 400", tc.method, tc.path, tc.body, w.Code)
		}
	}
}

func salesFixture(t *testing.T) (http.Handler, string, string) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to run against a migrated test database")
	}
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	router := newRouter(pool)
	company := func() string {
		t.Helper()
		w := request(router, "POST", "/api/businesses", `{"name":"Crona integration test"}`)
		var b models.Business
		if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &b) != nil || b.ID == "" {
			t.Fatalf("create business: %d %s", w.Code, w.Body)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(context.Background(), "DELETE FROM businesses WHERE id = $1", b.ID); err != nil {
				t.Error(err)
			}
		})
		return "/api/businesses/" + b.ID
	}

	return router, company(), company()
}

func TestDailySalesWithPostgres(t *testing.T) {
	router, cafe, other := salesFixture(t)
	const daily = "/analytics/daily?date=2026-12-09"
	check := func(method, path, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		w := request(router, method, path, body)
		if w.Code != status {
			t.Fatalf("%s %s: got %d %s, want %d", method, path, w.Code, w.Body, status)
		}
		return w
	}
	checkReport := func(count, revenue, peakCount int64, hour int, sales ...models.HourlySales) {
		t.Helper()
		w := check("GET", cafe+daily, "", 200)
		var report models.DailySales
		if err := json.Unmarshal(w.Body.Bytes(), &report); err != nil {
			t.Fatal(err)
		}
		gotHour := -1
		if report.PeakHour != nil {
			gotHour = *report.PeakHour
		}
		if report.Date != "2026-12-09" || report.Timezone != "Europe/Moscow" ||
			report.ReceiptCount != count || report.RevenueKopecks != revenue ||
			report.PeakHourReceipts != peakCount || gotHour != hour {
			t.Errorf("unexpected daily sales: %s", w.Body)
		}
		var expected [24]models.HourlySales
		for h := range expected {
			expected[h].Hour = h
		}
		for _, bucket := range sales {
			expected[bucket.Hour] = bucket
		}
		if len(report.Hourly) != len(expected) {
			t.Fatalf("got %d hourly entries, want 24", len(report.Hourly))
		}
		for h, want := range expected {
			if got := report.Hourly[h]; got != want {
				t.Errorf("hourly[%d]: got %+v, want %+v", h, got, want)
			}
		}
	}
	receipt := func(id, at string, amount int) string {
		return fmt.Sprintf(`{"external_id":%q,"sold_at":%q,"amount_kopecks":%d}`, id, at, amount)
	}

	checkReport(0, 0, 0, -1)
	first := receipt("pos-1", "2026-12-08T21:00:00Z", 12000)
	codes := make(chan int, 8)
	for i := 0; i < cap(codes); i++ {
		go func() { codes <- request(router, "POST", cafe+"/receipts", first).Code }()
	}
	created := 0
	for i := 0; i < cap(codes); i++ {
		switch code := <-codes; code {
		case 201:
			created++
		case 200:
		default:
			t.Errorf("concurrent retry returned %d", code)
		}
	}
	if created != 1 {
		t.Fatalf("created %d copies, want 1", created)
	}

	check("POST", cafe+"/receipts", receipt("pos-1", "2026-12-09T00:00:00+03:00", 12000), 200)
	check("POST", cafe+"/receipts", receipt("pos-1", "2026-12-09T00:00:00+03:00", 999), 409)
	check("POST", other+"/receipts", first, 201)
	check("POST", cafe+"/receipts", receipt("prev", "2026-12-08T20:59:59Z", 999), 201)
	check("POST", cafe+"/receipts", receipt("next", "2026-12-09T21:00:00Z", 999), 201)
	check("POST", cafe+"/receipts", receipt("pos-2", "2026-12-09T14:10:00+03:00", 15000), 201)
	midnight := models.HourlySales{Hour: 0, ReceiptCount: 1, RevenueKopecks: 12000}
	checkReport(2, 27000, 1, 0, midnight, models.HourlySales{Hour: 14, ReceiptCount: 1, RevenueKopecks: 15000})
	check("POST", cafe+"/receipts", receipt("pos-3", "2026-12-09T14:50:00+03:00", 11000), 201)
	check("POST", cafe+"/receipts", receipt("last", "2026-12-09T20:59:59Z", 500), 201)
	checkReport(4, 38500, 2, 14, midnight,
		models.HourlySales{Hour: 14, ReceiptCount: 2, RevenueKopecks: 26000},
		models.HourlySales{Hour: 23, ReceiptCount: 1, RevenueKopecks: 500})

	const missing = "/api/businesses/00000000-0000-0000-0000-000000000000"
	check("GET", missing+daily, "", 404)
	check("POST", missing+"/receipts", first, 404)
}

func TestSalesWeekComparisonWithPostgres(t *testing.T) {
	router, cafe, other := salesFixture(t)
	report := func(date string) models.DailySales {
		t.Helper()
		w := request(router, "GET", cafe+"/analytics/daily?date="+date, "")
		var data models.DailySales
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &data) != nil {
			t.Fatalf("report: %d %s", w.Code, w.Body)
		}
		return data
	}
	add := func(company, id, when string, amount int) {
		t.Helper()
		body := fmt.Sprintf(`{"external_id":%q,"sold_at":%q,"amount_kopecks":%d}`, id, when, amount)
		if w := request(router, "POST", company+"/receipts", body); w.Code != 201 {
			t.Fatalf("receipt: %d %s", w.Code, w.Body)
		}
	}
	const selected = "2027-01-04"
	add(other, "outside", "2026-12-28T15:00:00+03:00", 50000)
	add(cafe, "before", "2026-12-27T20:59:59Z", 50000)
	add(cafe, "after", "2026-12-28T21:00:00Z", 50000)
	empty := report(selected)
	if empty.PreviousWeek != nil || empty.AverageReceiptKopecks != nil {
		t.Fatalf("missing sales: %+v", empty)
	}
	add(cafe, "week-start", "2026-12-27T21:00:00Z", 100)
	add(cafe, "week-end", "2026-12-28T20:59:59Z", 101)
	history := report(selected)
	if history.ReceiptCount != 0 || history.PreviousWeek == nil {
		t.Fatal("history changed selected day or disappeared")
	}
	add(cafe, "t1", "2027-01-04T13:00:00+03:00", 149)
	add(cafe, "t2", "2027-01-04T13:01:00+03:00", 151)
	add(cafe, "t3", "2027-01-04T13:02:00+03:00", 151)
	data := report(selected)
	if data.AverageReceiptKopecks == nil || *data.AverageReceiptKopecks != 150 ||
		data.RevenueKopecks != 451 || data.ReceiptCount != 3 || data.PeakHour == nil || *data.PeakHour != 13 {
		t.Fatalf("current day: %+v", data)
	}
	prev := data.PreviousWeek
	if prev == nil || prev.Date != "2026-12-28" || prev.ReceiptCount != 2 || prev.RevenueKopecks != 201 ||
		prev.AverageReceiptKopecks == nil || *prev.AverageReceiptKopecks != 101 ||
		prev.PeakHour == nil || *prev.PeakHour != 0 || len(prev.Hourly) != 24 ||
		prev.Hourly[0].RevenueKopecks != 100 || prev.Hourly[23].RevenueKopecks != 101 || prev.Hourly[13].ReceiptCount != 0 {
		t.Fatalf("previous week: %+v", prev)
	}
}
