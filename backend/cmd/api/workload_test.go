package main

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func TestCashierShiftValidation(t *testing.T) {
	router := newRouter(nil)
	const path = "/api/businesses/00000000-0000-0000-0000-000000000001/cashier-shifts"
	for _, body := range []string{
		`{}`,
		`{"cashier_id":"c","starts_at":"2026-12-10T10:00:00Z"}`,
		`{"cashier_id":" ","starts_at":"2026-12-10T09:00:00Z","ends_at":"2026-12-10T10:00:00Z"}`,
		`{"cashier_id":"c","starts_at":"2026-12-10T10:00:00Z","ends_at":"2026-12-10T10:00:00Z"}`,
		`{"cashier_id":"c","starts_at":"2026-12-10T11:00:00Z","ends_at":"2026-12-10T10:00:00Z"}`,
		`{"cashier_id":"c","starts_at":"2026-12-10T09:00:00","ends_at":"2026-12-10T10:00:00Z"}`,
	} {
		if w := request(router, "POST", path, body); w.Code != 400 {
			t.Errorf("%s: got %d, want 400", body, w.Code)
		}
	}
}

func TestCashierWorkloadWithPostgres(t *testing.T) {
	router, cafe, other := salesFixture(t)
	const day = "/analytics/cashier-workload?date=2026-12-10"
	const missing = "/api/businesses/00000000-0000-0000-0000-000000000000"
	shift := func(company, cashier, start, end string, status int) {
		t.Helper()
		body := fmt.Sprintf(`{"cashier_id":%q,"starts_at":%q,"ends_at":%q}`, cashier, start, end)
		if w := request(router, "POST", company+"/cashier-shifts", body); w.Code != status {
			t.Fatalf("shift %s: got %d %s, want %d", body, w.Code, w.Body, status)
		}
	}
	sale := func(company, id, soldAt string) {
		t.Helper()
		body := fmt.Sprintf(`{"external_id":%q,"sold_at":%q,"amount_kopecks":100}`, id, soldAt)
		if w := request(router, "POST", company+"/receipts", body); w.Code != 201 {
			t.Fatalf("receipt %s: %d %s", id, w.Code, w.Body)
		}
	}
	get := func() []models.CashierWorkloadHour {
		t.Helper()
		w := request(router, "GET", cafe+day, "")
		var report models.CashierWorkload
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &report) != nil || len(report.Hourly) != 24 ||
			report.Timezone != "Europe/Moscow" || report.Date != "2026-12-10" {
			t.Fatalf("workload: %d %s", w.Code, w.Body)
		}
		for h, row := range report.Hourly {
			if row.Hour != h {
				t.Fatalf("index %d has hour %d", h, row.Hour)
			}
		}
		return report.Hourly
	}
	for _, row := range get() {
		if row.ReceiptCount != 0 || row.CashierCount != 0 || row.CashierHours != 0 ||
			row.ReceiptsPerCashier != nil || row.ReceiptsPerCashierHour != nil {
			t.Fatalf("empty hour: %+v", row)
		}
	}

	const start = "2026-12-10T09:00:00+03:00"
	const end = "2026-12-10T11:00:00+03:00"
	shift(cafe, "A", start, end, 201)
	shift(cafe, "A", "2026-12-10T06:00:00Z", end, 200)
	shift(cafe, "A", start, "2026-12-10T15:00:00+03:00", 409)
	shift(cafe, "A", "2026-12-10T10:15:00+03:00", end, 201)
	shift(cafe, "B", "2026-12-10T10:30:00+03:00", end, 201)
	shift(cafe, "C", "2026-12-09T23:30:00+03:00", "2026-12-10T00:30:00+03:00", 201)
	shift(cafe, "B", "2026-12-10T22:10:00+03:00", "2026-12-10T22:25:00+03:00", 201)
	shift(cafe, "B", "2026-12-10T22:40:00+03:00", "2026-12-10T22:55:00+03:00", 201)
	shift(other, "X", start, end, 201)
	shift(missing, "A", start, end, 404)
	for i := 0; i < 6; i++ {
		sale(cafe, fmt.Sprintf("r%d", i), "2026-12-10T07:40:00Z")
	}
	sale(cafe, "midnight", "2026-12-09T21:00:00Z")
	sale(cafe, "no-shift", end)
	sale(cafe, "outside-day", "2026-12-10T21:00:00Z")
	sale(other, "other-receipt", "2026-12-10T10:00:00+03:00")

	hours := get()
	check := func(h int, receipts, cashiers int64, duration, perCashier, perHour float64) {
		t.Helper()
		row := hours[h]
		if row.ReceiptCount != receipts || row.CashierCount != cashiers || row.CashierHours != duration ||
			row.ReceiptsPerCashier == nil || *row.ReceiptsPerCashier != perCashier ||
			row.ReceiptsPerCashierHour == nil || *row.ReceiptsPerCashierHour != perHour {
			t.Errorf("unexpected hour %d: %+v", h, row)
		}
	}
	check(0, 1, 1, 0.5, 1, 2)
	check(9, 0, 1, 1, 0, 0)
	check(10, 6, 2, 1.5, 3, 4)
	check(22, 0, 1, 0.5, 0, 0)
	if row := hours[11]; row.ReceiptCount != 1 || row.CashierCount != 0 || row.CashierHours != 0 ||
		row.ReceiptsPerCashier != nil || row.ReceiptsPerCashierHour != nil {
		t.Errorf("receipt without recorded shifts: %+v", row)
	}
	for path, status := range map[string]int{
		missing + day: 404,
		cafe + "/analytics/cashier-workload?date=2026-02-31": 400,
	} {
		if w := request(router, "GET", path, ""); w.Code != status {
			t.Errorf("GET %s: got %d, want %d", path, w.Code, status)
		}
	}
}
