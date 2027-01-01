package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func TestStaffingRecommendationsWithPostgres(t *testing.T) {
	router, cafe, other := salesFixture(t)
	const path = "/analytics/staffing-recommendations?date=2025-03-31"
	get := func() models.StaffingRecommendations {
		t.Helper()
		w := request(router, "GET", cafe+path, "")
		var report models.StaffingRecommendations
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &report) != nil || len(report.Hourly) != 24 {
			t.Fatalf("recommendations: %d %s", w.Code, w.Body)
		}
		return report
	}
	post := func(path, body string) {
		t.Helper()
		if w := request(router, "POST", path, body); w.Code != 201 {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body)
		}
	}
	shift := func(company, id, date, start, end string) {
		t.Helper()
		post(company+"/cashier-shifts", fmt.Sprintf(`{"cashier_id":%q,"starts_at":"%sT%s:00+03:00","ends_at":"%sT%s:00+03:00"}`, id, date, start, date, end))
	}
	sales := func(company, date string, hour, count int) {
		t.Helper()
		for i := 0; i < count; i++ {
			post(company+"/receipts", fmt.Sprintf(`{"external_id":"%s-%d-%d","sold_at":"%sT%02d:00:00+03:00","amount_kopecks":100}`, date, hour, i, date, hour))
		}
	}

	empty := get()
	if empty.BaselineReceiptsPerCashierHour != nil || empty.BaselineDays != 0 {
		t.Fatalf("empty baseline: %+v", empty)
	}
	for i, h := range empty.Hourly {
		if h.Hour != i || h.ObservedDays != 0 || h.RecommendedCashiers != nil || h.AdditionalCashiers != nil || h.IsPeak {
			t.Fatalf("empty hour: %+v", h)
		}
	}

	days := []string{"2025-03-24", "2025-03-17", "2025-03-10", "2025-03-03"}
	for i, day := range days {
		shift(cafe, "A", day, "08:00", "12:00")
		sales(cafe, day, 9, 2)
		sales(cafe, day, 10, []int{4, 6, 6, 12}[i])
		sales(cafe, day, 11, 2)
		sales(cafe, day, 23, 1)
		if i == 0 {
			one := get()
			if one.BaselineReceiptsPerCashierHour != nil || one.Hourly[10].ObservedDays != 1 || one.Hourly[10].RecommendedCashiers != nil {
				t.Fatalf("single comparable day: %+v", one.Hourly[10])
			}
		}
	}
	// The planning date, other weekdays, older weeks and other tenants must not enter the forecast.
	sales(cafe, "2025-03-31", 17, 15)
	sales(cafe, "2025-03-30", 17, 15)
	sales(cafe, "2025-02-24", 17, 15)
	sales(other, days[0], 17, 15)
	sales(cafe, days[1], 17, 1)
	shift(other, "X", "2025-03-31", "09:00", "12:00")
	shift(cafe, "A", "2025-03-31", "09:00", "11:30")
	shift(cafe, "A", "2025-03-31", "09:30", "11:00")
	shift(cafe, "B", "2025-03-31", "10:00", "10:15")
	shift(cafe, "C", "2025-03-31", "10:30", "10:45")
	shift(cafe, "E", "2025-03-31", "10:45", "11:00")
	shift(cafe, "D", "2025-03-31", "11:30", "12:00")

	r := get()
	if r.Date != "2025-03-31" || r.Timezone != "Europe/Moscow" || !slices.Equal(r.HistoryDates, days) ||
		r.BaselineDays != 4 || r.BaselineReceiptsPerCashierHour == nil || *r.BaselineReceiptsPerCashierHour != 2 {
		t.Fatalf("unexpected report inputs: %+v", r)
	}
	if !r.HasSchedule || empty.HasSchedule || len(r.Hourly[10].Samples) != 4 || r.Hourly[10].Samples[0].Date != days[0] || r.Hourly[10].Samples[0].Receipts != 4 || r.Hourly[10].Samples[3].Receipts != 12 || r.Hourly[10].ScheduledHours != 1.75 || r.Hourly[17].RecordedReceipts != 15 {
		t.Fatal("inconsistent evidence for staffing plan")
	}
	check := func(hour int, volume int64, required, scheduled, extra int, peak bool) {
		t.Helper()
		h := r.Hourly[hour]
		if h.Hour != hour || h.ObservedDays != 4 || h.PlanningReceipts == nil || *h.PlanningReceipts != volume ||
			h.RecommendedCashiers == nil || *h.RecommendedCashiers != required || h.ScheduledMinCashiers != scheduled ||
			h.AdditionalCashiers == nil || *h.AdditionalCashiers != extra || h.IsPeak != peak {
			t.Errorf("unexpected hour %d: %+v", hour, h)
		}
	}
	check(8, 0, 1, 0, 1, false)
	check(9, 2, 1, 1, 0, false)
	check(10, 6, 3, 1, 2, true)
	if e := r.Hourly[10].Estimate; e == nil || e.Observations != 4 || e.ValidationDays != 2 || e.Receipts > 12 || r.Hourly[17].Estimate != nil {
		t.Fatalf("unexpected demand estimate: %+v", e)
	}
	check(11, 2, 1, 1, 0, false)
	if h := r.Hourly[17]; h.ObservedDays != 1 || h.PlanningReceipts != nil || h.RecommendedCashiers != nil || h.IsPeak {
		t.Errorf("unreliable hour: %+v", h)
	}
	// Inputs below are UTC. The report date is Moscow time (UTC+3).
	window := func(start, end string, extra int) models.ReinforcementInterval {
		t.Helper()
		at := func(clock string) time.Time {
			instant, err := time.Parse(time.RFC3339Nano, "2025-03-31T"+clock+"Z")
			if err != nil {
				t.Fatal(err)
			}
			return instant
		}
		return models.ReinforcementInterval{StartsAt: at(start), EndsAt: at(end), AdditionalCashiers: extra}
	}
	checkWindows := func(h int, want []models.ReinforcementInterval) {
		t.Helper()
		got := r.Hourly[h].ReinforcementIntervals
		if (got == nil) != (want == nil) || !slices.Equal(got, want) {
			t.Errorf("hour %d intervals: got %#v, want %#v", h, got, want)
		}
	}
	checkWindows(8, []models.ReinforcementInterval{window("05:00:00", "06:00:00", 1)})
	checkWindows(9, []models.ReinforcementInterval{})
	checkWindows(10, []models.ReinforcementInterval{
		window("07:00:00", "07:15:00", 1), window("07:15:00", "07:30:00", 2),
		window("07:30:00", "08:00:00", 1),
	})
	checkWindows(11, []models.ReinforcementInterval{})
	checkWindows(17, nil)
	checkWindows(23, []models.ReinforcementInterval{window("20:00:00", "21:00:00", 1)})

	// A covered break must separate otherwise identical shortfalls on either side.
	post(cafe+"/cashier-shifts", `{"cashier_id":"F","starts_at":"2025-03-31T10:35:10.123456+03:00","ends_at":"2025-03-31T10:40:00+03:00"}`)
	r = get()
	checkWindows(10, []models.ReinforcementInterval{
		window("07:00:00", "07:15:00", 1), window("07:15:00", "07:30:00", 2),
		window("07:30:00", "07:35:10.123456", 1), window("07:40:00", "08:00:00", 1),
	})
	for url, status := range map[string]int{
		cafe + "/analytics/staffing-recommendations?date=2025-02-31":  400,
		"/api/businesses/00000000-0000-0000-0000-000000000000" + path: 404,
	} {
		if w := request(router, "GET", url, ""); w.Code != status {
			t.Errorf("GET %s: %d, want %d", url, w.Code, status)
		}
	}
}
